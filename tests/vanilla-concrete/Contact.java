import java.io.*;
import net.minecraft.core.*;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.entity.item.*;
import net.minecraft.world.phys.AABB;
import net.minecraft.tags.FluidTags;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.registries.Registries;

// Read every registered water-bearing state on this core. Separately check
// real neighbor notifications without running a fluid or gravity tick.
class Experiment implements AutoCloseable {
  final ServerLevel w;
  boolean done;
  int warm;
  Experiment(ServerLevel world,String[] args) {
    w=world;
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void beforeTick() {
    if(done||++warm<24||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
    var p=new BlockPos(8,192,8);
    var dirs=new Direction[]{Direction.EAST,Direction.WEST,Direction.SOUTH,Direction.NORTH,Direction.UP,Direction.DOWN};
    try(var faces=new PrintWriter("wet.tsv");var moves=new PrintWriter("contact.tsv")){
      for(var b:BuiltInRegistries.BLOCK) for(var s:b.getStateDefinition().getPossibleStates()){
        if(!s.getFluidState().is(FluidTags.WATER))continue;
        int mask=0;
        for(int d=0;d<5;d++) if(!s.isFaceSturdy(w,p,dirs[d].getOpposite()))mask|=1<<d;
        faces.println(s+" "+mask+" "+FallingBlock.isFree(s));
      }
      var registry=w.registryAccess().lookupOrThrow(Registries.BLOCK);
      var powder=BlockStateParser.parseForBlock(registry,"minecraft:white_concrete_powder",false).blockState();
      var concrete=BlockStateParser.parseForBlock(registry,"minecraft:white_concrete",false).blockState();
      for(String spec:new String[]{
        "water", "water[level=5]",
        "oak_slab[type=bottom,waterlogged=true]", "oak_slab[type=top,waterlogged=true]",
        "oak_trapdoor[open=true,facing=east,waterlogged=true]",
        "oak_trapdoor[open=false,half=bottom,waterlogged=true]",
        "oak_stairs[facing=east,shape=straight,waterlogged=true]",
        "oak_stairs[facing=east,shape=inner_left,waterlogged=true]",
        "oak_stairs[facing=east,shape=outer_left,waterlogged=true]",
        "glass_pane[waterlogged=true]", "oak_fence[waterlogged=true]",
        "oak_slab[type=bottom,waterlogged=false]"
      }){
        var s=BlockStateParser.parseForBlock(registry,"minecraft:"+spec,false).blockState();
        int mask=0;
        for(int d=0;d<6;d++) {
          var q=p.relative(dirs[d]);
          w.setBlock(p.below(),Blocks.STONE.defaultBlockState(),Block.UPDATE_KNOWN_SHAPE);
          w.setBlock(p,powder,Block.UPDATE_KNOWN_SHAPE);
          w.setBlockAndUpdate(q,s);
          if(w.getBlockState(p)==concrete) mask|=1<<d;
          w.setBlock(p,Blocks.AIR.defaultBlockState(),Block.UPDATE_KNOWN_SHAPE);
          w.setBlock(q,Blocks.AIR.defaultBlockState(),Block.UPDATE_KNOWN_SHAPE);
        }
        moves.println(s+" "+mask);
      }
      // A single free flight tick. Horizontal endpoints clear the wall in
      // the last case, but the straight source ray meets its dry face first.
      record Flight(double vx,double vy,int dx,int dy,String medium,boolean wall) {}
      var origin=new BlockPos(4,240,8);
      var bounds=new AABB(origin).inflate(8);
      try(var out=new PrintWriter("sweep.tsv")){
        for(var f:new Flight[]{
          new Flight(0,-3.2,0,-2,"water",false),
          new Flight(0,-3.2,0,-2,"water[level=3]",false),
          new Flight(0,-2.4,0,-3,"water[level=3]",false),
          new Flight(0,-2.1,0,-3,"oak_slab[type=bottom,waterlogged=true]",false),
          new Flight(0,-2.1,0,-3,"oak_slab[type=bottom,waterlogged=false]",false),
          new Flight(0,-2.1,0,-3,"rail[waterlogged=true]",false),
          new Flight(0,-3.2,0,-2,"glow_lichen[waterlogged=true,down=true]",false),
          new Flight(0,-3.2,0,-2,"seagrass",false),
          new Flight(0,-3.2,0,-2,"tall_seagrass",false),
          new Flight(0,-3.2,0,-2,"kelp",false),
          new Flight(0,-3.2,0,-2,"kelp_plant",false),
          new Flight(0,-.97,0,-1,"water",false),
          new Flight(3.3,-.08,1,-1,"water",false),
          new Flight(3.8,-2.47,2,-1,"water",false),
          new Flight(3.9,-3,2,-2,"water",true)
        }){
          var target=origin.offset(f.dx,f.dy,0);
          var wall=origin.offset(1,-1,0);
          var material=BlockStateParser.parseForBlock(registry,"minecraft:"+f.medium,false).blockState();
          w.setBlock(target,material,Block.UPDATE_KNOWN_SHAPE);
          if(f.wall) w.setBlock(wall,Blocks.STONE.defaultBlockState(),Block.UPDATE_KNOWN_SHAPE);
          var b=FallingBlockEntity.fall(w,origin,powder);
          b.setDeltaMovement(f.vx,f.vy,0);
          b.tick();
          var drops=w.getEntitiesOfClass(ItemEntity.class,bounds);
          out.println(f.vx+" "+f.vy+" "+f.dx+" "+f.dy+" "+material+" "+f.wall+" "+
            w.getBlockState(target)+" "+b.isRemoved()+" "+drops.size());
          for(var drop:drops) drop.discard();
          b.discard();
          w.setBlock(target,Blocks.AIR.defaultBlockState(),Block.UPDATE_KNOWN_SHAPE);
          if(f.wall)w.setBlock(wall,Blocks.AIR.defaultBlockState(),Block.UPDATE_KNOWN_SHAPE);
        }
      }
      done=true;
    } catch(Exception ex){throw new RuntimeException(ex);}
  }
  boolean step(){return done;}
  boolean clockDuringTrial(){return false;}
  public void close(){}
}
