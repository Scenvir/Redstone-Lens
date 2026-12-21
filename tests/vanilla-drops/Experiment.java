import java.io.*;
import net.minecraft.core.*;
import net.minecraft.server.level.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.phys.AABB;

// Run in an isolated Java test world using the Lab tick callbacks.
class Experiment implements AutoCloseable {
  final ServerLevel w;
  int age=-1, warm=0;
  PrintWriter relay;
  final Block[] subjects = {Blocks.REDSTONE_WIRE, Blocks.REDSTONE_TORCH, Blocks.REPEATER,
    Blocks.COMPARATOR, Blocks.LEVER, Blocks.STONE_BUTTON, Blocks.STONE_PRESSURE_PLATE,
    Blocks.RAIL, Blocks.POWERED_RAIL, Blocks.TORCH, Blocks.CARPET.white(), Blocks.TRIPWIRE,
    Blocks.DANDELION, Blocks.SUGAR_CANE, Blocks.SNOW, Blocks.SCAFFOLDING, Blocks.LADDER};
  BlockPos at(int k,int lane){return new BlockPos(4+lane*4,70+12*k,8);}
  Experiment(ServerLevel w,String[] args){
    this.w=w;
    w.setChunkForced(0,0,true);
  }
  void beforeTick(){
    if(age>=0)return;
    if(++warm>2000)throw new IllegalStateException();
    if(warm<15||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    age=0;
    try{
      relay=new PrintWriter("drops.tsv");
      for(int k=0;k<subjects.length;k++)for(int lane=0;lane<3;lane++){
        var p=at(k,lane);
        for(int x=-1;x<=1;x++)for(int z=-2;z<=2;z++)for(int y=-1;y<=2;y++)
          w.setBlock(p.offset(x,y,z),(y<0||x!=0||Math.abs(z)==2?Blocks.STONE:Blocks.AIR).defaultBlockState(),2);
        var state=subjects[k].defaultBlockState();
        if(k==4||k==5)state=state.setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.ATTACH_FACE,net.minecraft.world.level.block.state.properties.AttachFace.FLOOR);
        if(k==12)w.setBlock(p.below(),Blocks.DIRT.defaultBlockState(),2);
        if(k==13){
          w.setBlock(p.below(),Blocks.SAND.defaultBlockState(),2);
          w.setBlock(p.below().east(),Blocks.WATER.defaultBlockState(),2);
        }
        if(k==16)state=state.setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.HORIZONTAL_FACING,Direction.WEST);
        w.setBlock(p,state,2);
        if(lane==0)w.setBlockAndUpdate(p.north(),Blocks.WATER.defaultBlockState());
        if(lane==1){
          w.setBlock(p.north(),Blocks.PISTON.defaultBlockState().setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.FACING,Direction.SOUTH),2);
          w.setBlockAndUpdate(p.north(2),Blocks.REDSTONE_BLOCK.defaultBlockState());
        }
        if(lane==2)w.setBlockAndUpdate(p.below(),Blocks.AIR.defaultBlockState());
      }
      for(int x=-2;x<=2;x++)for(int z=-2;z<=2;z++)w.setBlock(new BlockPos(8+x,285,8+z),Blocks.DIRT.defaultBlockState(),2);
      var e=new ServerExplosion(w,null,null,null,new Vec3(8.5,286.06125,8.5),4.0f,false,Explosion.BlockInteraction.DESTROY);
      w.getRandom().setSeed(123);
      e.explode();
      items(new BlockPos(8,285,8),6);
      var item=new net.minecraft.world.entity.item.ItemEntity(w,8.5,301.375,8.5,new net.minecraft.world.item.ItemStack(net.minecraft.world.item.Items.DIRT));
      item.setDeltaMovement(0.03125,0.2,-0.0625);
      for(int tick=1;tick<=16;tick++){
        item.tick();
        var v=item.getDeltaMovement();
        relay.println("flight "+tick+" "+item.getX()+" "+item.getY()+" "+item.getZ()+" "+v.x+" "+v.y+" "+v.z);
      }
    }catch(Exception e){throw new RuntimeException(e);}
  }
  void items(BlockPos p,double r){
    for(var i:w.getEntitiesOfClass(net.minecraft.world.entity.item.ItemEntity.class,new AABB(p).inflate(r)))relay.println("item "+i.getItem()+" "+i.position()+" "+i.getDeltaMovement());
  }
  boolean step(){
    if(age<0||++age<7)return false;
    for(int k=0;k<subjects.length;k++){
      relay.print(subjects[k]+" "+w.getBlockState(at(k,0).north()).getBlock());
      for(int lane=0;lane<3;lane++)relay.print(" "+w.getBlockState(at(k,lane)).getBlock());
      relay.println();
      for(int lane=0;lane<3;lane++)items(at(k,lane),1.8);
    }
    return true;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){relay.close();System.out.println("MEASURED "+age);}
}
