import java.io.*;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.item.*;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.Blocks;

// Lab's isolated overworld. Tick each item separately to exclude merging and
// spawning randomness. Include an entry from above and a one-tick crossing.
class Experiment implements AutoCloseable {
  final ServerLevel w;
  int warm;
  boolean done;
  Experiment(ServerLevel w,String[] args) {
    this.w=w;
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void beforeTick() {
    if (++warm<20 || !w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
    try (var out = new PrintWriter("lava.tsv")) {
      for(var item:BuiltInRegistries.ITEM)
        if(item!=Items.AIR && new ItemEntity(w,8.5,205,8.5,new ItemStack(item)).fireImmune())
          out.println("immune "+BuiltInRegistries.ITEM.getKey(item));
      for (int x=6;x<=10;x++)for(int z=6;z<=10;z++)
        w.setBlock(new BlockPos(x,199,z),Blocks.STONE.defaultBlockState(),2);
      w.setBlock(new BlockPos(8,200,8),Blocks.LAVA.defaultBlockState(),2);
      int scenario=0;
      for (var start:new double[][]{
          {8.5,200.5,0,0}, {8.5,201.25,0,-0.2}, {7.5,200.25,0.7,0}, {7.5,200.25,1.1,0},
          {8.5,200.9,0,0}, {8.5,200.05,0,0}, {8.5,200.5,0.05,0},
          {7.5,200.25,2,0}, {8.5,200.25,2,0}, {7.5,201.5,2,-0.8}, {9.5,200.25,-2,0},
          {7.5,202.5,2,-1.6}, {7.5,200.5,2,0.6}, {8.95,200.5,0.25,0}, {7.5,201,2,0}
      }) {
        var b=new ItemEntity(w,start[0],start[1],8.5,new ItemStack(scenario==6?Items.NETHERITE_INGOT:Items.CARPET.white()));
        b.setDeltaMovement(start[2],start[3],0);
        for(int t=1;t<=(scenario>=7?3:10);t++) {
          b.tick();
          var v=b.getDeltaMovement();
          out.println(scenario+" "+t+" "+b.isRemoved()+" "+b.getX()+" "+(b.getY()-200)+" "+v.x+" "+v.y);
          if(b.isRemoved()) break;
        }
        scenario++;
      }
      done=true;
    } catch(Exception ex) {throw new RuntimeException(ex);}
  }
  boolean step(){return done;}
  boolean clockDuringTrial(){return false;}
  public void close(){}
}
